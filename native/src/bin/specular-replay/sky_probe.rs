//! Explicit diagnostic return selection; never used by the game or normal replay.
pub fn component(control: &str) -> Option<&'static str> {
    match control {
        "probe-sky-full" => Some("full"),
        "probe-sky-stars" => Some("stars"),
        "probe-sky-atmosphere" => Some("atmosphere"),
        "probe-sky-sun" => Some("sun"),
        "probe-sky-ring" => Some("ring"),
        _ => None,
    }
}

pub fn select(source: &str, component: &str) -> Result<String, String> {
    let signature = "fn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {";
    let next = "\nfn getSkyColor(rd: vec3f) -> vec3f {";
    if source.matches(signature).count() != 1 || source.matches(next).count() != 1 {
        return Err("Captured sky function boundary changed".into());
    }
    let start = source.find(signature).unwrap();
    let end = source.find(next).unwrap();
    if start >= end { return Err("Captured sky function order changed".into()); }
    let body = &source[start..end];
    let early = "return stars + rawSunDisk + orbitalRingSkyGlow(rd, uCamPos());";
    let last = "return sky;";
    if body.matches(early).count() != 1 || body.matches(last).count() != 1 {
        return Err("Captured sky return contract changed".into());
    }
    let (vacuum, atmosphere) = match component {
        "full" => return Ok(source.into()),
        "stars" => ("stars", "stars * (1.0 - atmosphere.a)"),
        "atmosphere" => ("vec3f(0.0)", "atmosphere.rgb"),
        "sun" => ("rawSunDisk", "sunDisk"),
        "ring" => ("orbitalRingSkyGlow(rd, uCamPos())", "orbitalRingSkyGlow(rd, uCamPos())"),
        _ => return Err("Unknown sky diagnostic component".into()),
    };
    let changed = body.replace(early, &format!("return {vacuum};"))
        .replace(last, &format!("return {atmosphere};"));
    Ok(format!("{}{}{}", &source[..start], changed, &source[end..]))
}

#[cfg(test)]
mod tests {
    use super::*;
    const FIXTURE: &str = "prefix\nfn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {\n if (true) { return stars + rawSunDisk + orbitalRingSkyGlow(rd, uCamPos()); }\n return sky;\n}\n\nfn getSkyColor(rd: vec3f) -> vec3f { return getSkyColorInternal(rd,0.0); }\nsuffix";
    #[test]
    fn identity_and_scoped_component_selection() {
        assert_eq!(select(FIXTURE,"full").unwrap(), FIXTURE);
        for name in ["stars","atmosphere","sun","ring"] {
            let result=select(FIXTURE,name).unwrap();
            assert!(result.starts_with("prefix\n"));
            assert!(result.ends_with("fn getSkyColor(rd: vec3f) -> vec3f { return getSkyColorInternal(rd,0.0); }\nsuffix"));
            assert!(!result.contains("return sky;"));
        }
        assert!(select(FIXTURE,"unknown").is_err());
        assert!(component("probe-sky-unknown").is_none());
    }
    #[test]
    fn changed_or_ambiguous_capture_rejects() {
        for bad in [FIXTURE.replace("return sky;","return changed;"),
            FIXTURE.replace("return sky;","return sky; return sky;"),
            format!("{FIXTURE}{FIXTURE}"), "".into()] {
            assert!(select(&bad,"stars").is_err());
        }
    }
}
