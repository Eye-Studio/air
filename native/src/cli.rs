//! Desktop launch argument parsing for the ordinary native host.
//!
//! Operator-facing only: no environment overrides and no browser/mobile path.

use crate::scene::GameSceneKind;
use crate::world::regional_relief::{RegionalReliefLocalPack, RegionalReliefQaPaths};
use std::path::{Path, PathBuf};

/// Parsed desktop launch options. Absent `--scene` keeps the normal scene menu.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct NativeLaunchArgs {
    pub scene: Option<GameSceneKind>,
    pub regional_relief_qa: Option<RegionalReliefQaPaths>,
    pub regional_relief_pack: Option<RegionalReliefLocalPack>,
}

/// Parse argv tokens after the program name.
///
/// Accepts `--scene <id>` and `--scene=<id>` using the same stable scene IDs as
/// the browser menu for native-supported scenes. Unknown tokens fail closed.
pub fn parse_native_launch_args<I, S>(args: I) -> Result<NativeLaunchArgs, String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut scene = None;
    let mut manifest = None;
    let mut payload = None;
    let mut pack_dir = None;
    let mut iter = args.into_iter();
    while let Some(raw) = iter.next() {
        let arg = raw.as_ref();
        if arg == "--scene" {
            let value = iter
                .next()
                .ok_or_else(|| missing_scene_value_message())?;
            scene = Some(parse_scene_value(value.as_ref())?);
        } else if let Some(value) = arg.strip_prefix("--scene=") {
            scene = Some(parse_scene_value(value)?);
        } else if arg == "--regional-relief-manifest" {
            let value = iter.next().ok_or_else(|| {
                "Missing value for --regional-relief-manifest; expected a manifest.json path"
                    .to_string()
            })?;
            manifest = Some(PathBuf::from(value.as_ref()));
        } else if let Some(value) = arg.strip_prefix("--regional-relief-manifest=") {
            manifest = Some(PathBuf::from(value));
        } else if arg == "--regional-relief-payload" {
            let value = iter.next().ok_or_else(|| {
                "Missing value for --regional-relief-payload; expected a payload.bin path"
                    .to_string()
            })?;
            payload = Some(PathBuf::from(value.as_ref()));
        } else if let Some(value) = arg.strip_prefix("--regional-relief-payload=") {
            payload = Some(PathBuf::from(value));
        } else if arg == "--regional-relief-pack-dir" {
            let value = iter.next().ok_or_else(|| {
                "Missing value for --regional-relief-pack-dir; expected an absolute directory path"
                    .to_string()
            })?;
            pack_dir = Some(parse_pack_dir(value.as_ref())?);
        } else if let Some(value) = arg.strip_prefix("--regional-relief-pack-dir=") {
            pack_dir = Some(parse_pack_dir(value)?);
        } else {
            return Err(format!(
                "Unknown argument {arg:?}; expected optional --scene <id>, \
                 --regional-relief-manifest <path>, --regional-relief-payload <path>, \
                 --regional-relief-pack-dir <absolute-dir>"
            ));
        }
    }
    let regional_relief_qa = match (manifest, payload) {
        (None, None) => None,
        (Some(manifest), Some(payload)) => Some(RegionalReliefQaPaths { manifest, payload }),
        _ => {
            return Err(
                "Regional relief QA requires both --regional-relief-manifest and \
                 --regional-relief-payload, or neither"
                    .into(),
            )
        }
    };
    Ok(NativeLaunchArgs {
        scene,
        regional_relief_qa,
        regional_relief_pack: pack_dir,
    })
}

fn parse_pack_dir(value: &str) -> Result<RegionalReliefLocalPack, String> {
    if value.is_empty() {
        return Err("Regional relief pack directory path must not be empty".into());
    }
    let directory = PathBuf::from(value);
    if !directory.is_absolute() {
        return Err(
            "Regional relief pack directory must be an absolute path for explicit QA admission"
                .into(),
        );
    }
    if !Path::new(&directory).is_dir() {
        return Err(format!(
            "Regional relief pack directory is not a directory: {}",
            directory.display()
        ));
    }
    Ok(RegionalReliefLocalPack { directory })
}

fn parse_scene_value(value: &str) -> Result<GameSceneKind, String> {
    if value.is_empty() {
        return Err(missing_scene_value_message());
    }
    GameSceneKind::from_stable_id(value).ok_or_else(|| {
        format!(
            "Unknown scene id {value:?}; expected one of: {}",
            GameSceneKind::STABLE_IDS.join(", ")
        )
    })
}

fn missing_scene_value_message() -> String {
    format!(
        "Missing value for --scene; expected one of: {}",
        GameSceneKind::STABLE_IDS.join(", ")
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn parse(args: &[&str]) -> Result<NativeLaunchArgs, String> {
        parse_native_launch_args(args.iter().copied())
    }

    #[test]
    fn absent_scene_keeps_menu_default() {
        assert_eq!(
            parse(&[]).unwrap(),
            NativeLaunchArgs {
                scene: None,
                regional_relief_qa: None,
                regional_relief_pack: None,
            }
        );
    }

    #[test]
    fn scene_orbit_space_form() {
        assert_eq!(
            parse(&["--scene", "orbit"]).unwrap(),
            NativeLaunchArgs {
                scene: Some(GameSceneKind::Orbit),
                regional_relief_qa: None,
                regional_relief_pack: None,
            }
        );
    }

    #[test]
    fn scene_equals_form_and_all_native_stable_ids() {
        for (id, kind) in [
            ("earth", GameSceneKind::Planet),
            ("lab-room", GameSceneKind::LabRoom),
            ("orbit", GameSceneKind::Orbit),
            ("lake", GameSceneKind::Lake),
            ("rocket", GameSceneKind::Rocket),
            ("forest", GameSceneKind::Forest),
        ] {
            let equals = format!("--scene={id}");
            assert_eq!(
                parse(&[equals.as_str()]).unwrap(),
                NativeLaunchArgs {
                    scene: Some(kind),
                    regional_relief_qa: None,
                    regional_relief_pack: None,
                }
            );
            assert_eq!(GameSceneKind::from_stable_id(id), Some(kind));
            assert_eq!(kind.stable_id(), id);
        }
        assert_eq!(
            GameSceneKind::STABLE_IDS,
            ["earth", "lab-room", "orbit", "lake", "rocket", "forest"]
        );
    }

    #[test]
    fn regional_relief_qa_paths_require_both_flags() {
        let qa = parse(&[
            "--scene",
            "earth",
            "--regional-relief-manifest",
            "manifest.json",
            "--regional-relief-payload",
            "payload.bin",
        ])
        .unwrap()
        .regional_relief_qa
        .unwrap();
        assert_eq!(qa.manifest, PathBuf::from("manifest.json"));
        assert_eq!(qa.payload, PathBuf::from("payload.bin"));
        for args in [
            &["--regional-relief-manifest", "m.json"][..],
            &["--regional-relief-payload", "p.bin"][..],
        ] {
            assert!(parse(args).is_err(), "{args:?}");
        }
    }

    #[test]
    fn last_scene_flag_wins() {
        assert_eq!(
            parse(&["--scene", "earth", "--scene=orbit"]).unwrap().scene,
            Some(GameSceneKind::Orbit)
        );
    }

    #[test]
    fn regional_relief_pack_dir_requires_absolute_existing_directory() {
        let temp = std::env::temp_dir();
        let abs = temp.join("air-regional-cli-pack-dir");
        let _ = std::fs::create_dir_all(&abs);
        let parsed = parse(&[
            "--regional-relief-pack-dir",
            abs.to_str().unwrap(),
        ])
        .unwrap()
        .regional_relief_pack
        .unwrap();
        assert_eq!(parsed.directory, abs);
        assert!(parse(&["--regional-relief-pack-dir", "relative/pack"]).is_err());
        let _ = std::fs::remove_dir_all(abs);
    }

    #[test]
    fn rejects_missing_unknown_and_browser_only_ids() {
        for args in [
            &["--scene"][..],
            &["--scene="][..],
            &["--scene", ""][..],
            &["--scene", "glass-liquid"][..],
            &["--scene", "planet"][..],
            &["--scnee", "orbit"][..],
            &["orbit"][..],
        ] {
            assert!(parse(args).is_err(), "{args:?}");
        }
    }
}