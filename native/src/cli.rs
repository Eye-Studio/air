//! Desktop launch argument parsing for the ordinary native host.
//!
//! Operator-facing only: no environment overrides and no browser/mobile path.

use crate::scene::GameSceneKind;

/// Parsed desktop launch options. Absent `--scene` keeps the normal scene menu.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct NativeLaunchArgs {
    pub scene: Option<GameSceneKind>,
    /// Opt-in Windows OpenXR gameplay loop (`openxr-vulkan` build only).
    pub vr: bool,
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
    let mut vr = false;
    let mut iter = args.into_iter();
    while let Some(raw) = iter.next() {
        let arg = raw.as_ref();
        if arg == "--vr" {
            vr = true;
            continue;
        }
        if arg == "--scene" {
            let value = iter
                .next()
                .ok_or_else(|| missing_scene_value_message())?;
            scene = Some(parse_scene_value(value.as_ref())?);
        } else if let Some(value) = arg.strip_prefix("--scene=") {
            scene = Some(parse_scene_value(value)?);
        } else {
            return Err(format!(
                "Unknown argument {arg:?}; expected optional --vr and/or --scene <id> where <id> is one of: {}",
                GameSceneKind::STABLE_IDS.join(", ")
            ));
        }
    }
    Ok(NativeLaunchArgs { scene, vr })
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

    fn parse(args: &[&str]) -> Result<NativeLaunchArgs, String> {
        parse_native_launch_args(args.iter().copied())
    }

    #[test]
    fn absent_scene_keeps_menu_default() {
        assert_eq!(
            parse(&[]).unwrap(),
            NativeLaunchArgs {
                scene: None,
                vr: false
            }
        );
    }

    #[test]
    fn vr_flag_without_scene() {
        assert_eq!(
            parse(&["--vr"]).unwrap(),
            NativeLaunchArgs {
                scene: None,
                vr: true
            }
        );
    }

    #[test]
    fn scene_orbit_space_form() {
        assert_eq!(
            parse(&["--scene", "orbit"]).unwrap(),
            NativeLaunchArgs {
                scene: Some(GameSceneKind::Orbit),
                vr: false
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
                    vr: false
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
    fn last_scene_flag_wins() {
        assert_eq!(
            parse(&["--scene", "earth", "--scene=orbit"]).unwrap().scene,
            Some(GameSceneKind::Orbit)
        );
    }

    #[test]
    fn rejects_missing_unknown_and_browser_only_ids() {
        for args in [
            &["--scene"][..],
            &["--scene="],
            &["--scene", ""],
            &["--scene", "glass-liquid"],
            &["--scene", "planet"],
            &["--scnee", "orbit"],
            &["orbit"],
        ] {
            assert!(parse(args).is_err(), "{args:?}");
        }
    }
}
