//! Desktop launch argument parsing for the ordinary native host.
//!
//! Operator-facing only: no environment overrides and no browser/mobile path.

use crate::scene::GameSceneKind;

/// Parsed desktop launch options. With neither option the scene menu opens.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct NativeLaunchArgs {
    pub scene: Option<GameSceneKind>,
    pub earth_site: Option<String>,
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
    let mut earth_site = None;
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
        } else if arg == "--earth-site" || arg.starts_with("--earth-site=") {
            let next;
            let value = if let Some(value) = arg.strip_prefix("--earth-site=") {
                value
            } else {
                next = iter.next().ok_or("Expected --earth-site latitude,longitude")?;
                next.as_ref()
            };
            let (lat, lon) = value.split_once(',').ok_or("Expected --earth-site latitude,longitude")?;
            let latitude = lat.trim().parse::<f64>().map_err(|_| "Invalid latitude")?;
            let longitude = lon.trim().parse::<f64>().map_err(|_| "Invalid longitude")?;
            if !(-90.0..=90.0).contains(&latitude) || !(-180.0..=180.0).contains(&longitude) {
                return Err("Earth site latitude must be in [-90,90] and longitude in [-180,180]".into());
            }
            earth_site = Some(value.to_owned());
        } else {
            return Err(format!(
                "Unknown argument {arg:?}; expected --earth-site latitude,longitude or --scene <id> where <id> is one of: {}",
                GameSceneKind::STABLE_IDS.join(", ")
            ));
        }
    }
    if earth_site.is_some() {
        if scene.is_some_and(|kind| !matches!(kind, GameSceneKind::Planet)) {
            return Err("--earth-site requires the Earth scene".into());
        }
        scene = Some(GameSceneKind::Planet);
    }
    Ok(NativeLaunchArgs { scene, earth_site })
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
        assert_eq!(parse(&[]).unwrap(), NativeLaunchArgs::default());
    }

    #[test]
    fn scene_orbit_space_form() {
        assert_eq!(
            parse(&["--scene", "orbit"]).unwrap(),
            NativeLaunchArgs {
                scene: Some(GameSceneKind::Orbit), earth_site: None,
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
                NativeLaunchArgs { scene: Some(kind), earth_site: None }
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
    fn earth_site_selects_earth_and_validates_coordinates() {
        for args in [["--earth-site", "27.98,86.925"], ["--scene=earth", "--earth-site=27.98,86.925"]] {
            let launch = parse(&args).unwrap();
            assert!(matches!(launch.scene, Some(GameSceneKind::Planet)));
            assert_eq!(launch.earth_site.as_deref(), Some("27.98,86.925"));
        }
        for arg in ["--earth-site", "--earth-site=91,0", "--earth-site=0,181", "--earth-site=NaN,0"] {
            assert!(parse(&[arg]).is_err());
        }
        assert!(parse(&["--earth-site=1,2", "--scene=orbit"]).is_err());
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
