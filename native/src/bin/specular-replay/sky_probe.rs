//! Explicit diagnostic return selection; never used by the game or normal replay.
pub fn component(control: &str) -> Option<&'static str> {
    match control {
        "probe-sky-full" => Some("full"),
        "probe-sky-stars" => Some("stars"),
        "probe-sky-atmosphere" => Some("atmosphere"),
        "probe-sky-sun" => Some("sun"),
        "probe-sky-ring" => Some("ring"),
        "probe-sky-candidate" => Some("candidate"),
        _ => None,
    }
}

pub fn select_candidate(source: &str, candidate: &str) -> Result<String, String> {
    if candidate.len() > 4096 { return Err("Star hash candidate exceeds budget".into()); }
    let module = naga::front::wgsl::parse_str(candidate).map_err(|_| "Invalid candidate WGSL")?;
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all())
        .validate(&module).map_err(|_| "Invalid candidate semantics")?;
    if module.functions.len()!=1 || module.functions.iter().next().and_then(|(_,f)| f.name.as_deref())!=Some("starHash")
        || !module.global_variables.is_empty() || !module.entry_points.is_empty()
        || !module.constants.is_empty() || !module.overrides.is_empty() {
        return Err("Candidate must contain only the pure starHash function".into());
    }
    let signature="fn starHash(p: vec3f) -> f32 {";
    let next="\nfn rotateY(";
    if source.matches(signature).count()!=1 || source.matches(next).count()!=1
        || !candidate.trim().starts_with(signature) { return Err("Captured star hash boundary changed".into()); }
    let start=source.find(signature).unwrap(); let end=source.find(next).unwrap();
    if start>=end { return Err("Captured star hash order changed".into()); }
    let original=naga::front::wgsl::parse_str(&source[start..end]).map_err(|_| "Invalid captured hash declaration")?;
    if original.functions.len()!=1 { return Err("One original hash declaration required".into()); }
    let (handle,_) = original.functions.iter().next().unwrap();
    let span=original.functions.get_span(handle).to_range().ok_or("Original hash span missing")?;
    // Naga 24's function span stops before its final closing brace.
    if !matches!(source[start+span.end..end].trim(), "" | "}") {
        return Err("Intervening declarations after original hash are not permitted".into());
    }
    Ok(format!("{}{}\n{}",&source[..start],candidate.trim(),&source[end..]))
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
    #[test]
    fn candidate_is_a_single_validated_pure_function() {
        let source="prefix\nfn starHash(p: vec3f) -> f32 { return 0.0; }\n\nfn rotateY(v: vec3f,a:f32)->vec3f{return v;}\nsuffix";
        let candidate="fn starHash(p: vec3f) -> f32 { return 0.5; }";
        let result=select_candidate(source,candidate).unwrap();
        assert!(result.starts_with("prefix\n")); assert!(result.ends_with("\nsuffix"));
        assert!(result.contains("return 0.5;"));
        for bad in [format!("var<private> state:f32; {candidate}"),
            format!("const state:f32=1.0; {candidate}"), format!("{candidate} fn other(){{}}"),
            candidate.replace("starHash","different"), "invalid".into(), "x".repeat(4097)] {
            assert!(select_candidate(source,&bad).is_err());
        }
        assert!(select_candidate(&format!("{source}{source}"),candidate).is_err());
        assert!(select_candidate(&source.replace("\nfn rotateY(","\nconst extra=1.0;\nfn rotateY("),candidate).is_err());
    }
}
