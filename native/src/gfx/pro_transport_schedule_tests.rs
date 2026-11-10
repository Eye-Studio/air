use super::execution_order;
use serde_json::{json, Value};

fn graph() -> Value {
    json!({"stages": [
        {"id": "directPrepare"},
        {"id": "directShadowBody"},
        {"id": "directCompose"}
    ]})
}

#[test]
fn absent_execution_metadata_preserves_descriptor_order() {
    let mut graph = graph();
    assert_eq!(execution_order(&graph).unwrap(), vec![0, 1, 2]);
    graph["manifest"] = json!({});
    assert_eq!(execution_order(&graph).unwrap(), vec![0, 1, 2]);
}

#[test]
fn repeated_execution_maps_to_unique_catalog_indices() {
    let mut graph = graph();
    graph["manifest"] = json!({"executionStageIds": [
        "directPrepare", "directShadowBody", "directShadowBody", "directCompose"
    ]});
    assert_eq!(execution_order(&graph).unwrap(), vec![0, 1, 1, 2]);
    assert_eq!(graph["stages"].as_array().unwrap().len(), 3);
    graph["manifest"]["executionStageIds"] = json!([
        "directCompose",
        "directShadowBody",
        "directPrepare",
        "directShadowBody"
    ]);
    assert_eq!(execution_order(&graph).unwrap(), vec![2, 1, 0, 1]);
}

#[test]
fn malformed_execution_metadata_rejects_instead_of_defaulting() {
    for invalid in [
        json!(null),
        json!(false),
        json!(1),
        json!("directPrepare"),
        json!({}),
        json!([]),
        json!([null]),
        json!([1]),
        json!([true]),
        json!([{}]),
        json!([[]]),
        json!([""]),
    ] {
        let mut graph = graph();
        graph["manifest"] = json!({"executionStageIds": invalid});
        assert!(execution_order(&graph).is_err(), "accepted {graph}");
    }
    for invalid in [json!(null), json!([]), json!("bad")] {
        let mut graph = graph();
        graph["manifest"] = invalid;
        assert!(execution_order(&graph).is_err());
    }
}

#[test]
fn unknown_and_omitted_stages_reject() {
    let mut graph = graph();
    graph["manifest"] = json!({"executionStageIds": [
        "directPrepare", "directShadowBody", "directCompose", "unknown"
    ]});
    assert!(execution_order(&graph).unwrap_err().contains("Unknown"));
    graph["manifest"]["executionStageIds"] = json!(["directPrepare", "directCompose"]);
    assert!(execution_order(&graph).unwrap_err().contains("omits"));
}

#[test]
fn invalid_and_duplicate_descriptor_ids_reject_even_without_schedule() {
    for stages in [
        json!([]),
        json!([{}]),
        json!([{"id": null}]),
        json!([{"id": 1}]),
        json!([{"id": ""}]),
        json!([{"id": "same"}, {"id": "same"}]),
    ] {
        assert!(execution_order(&json!({"stages": stages})).is_err());
    }
    assert!(execution_order(&json!({})).is_err());
    assert!(execution_order(&json!({"stages": {}})).is_err());
}

#[test]
fn execution_bound_is_inclusive_and_applies_to_default_order() {
    let mut graph = json!({"stages": [{"id": "body"}], "manifest": {
        "executionStageIds": vec!["body"; 128]
    }});
    assert_eq!(execution_order(&graph).unwrap(), vec![0; 128]);
    graph["manifest"]["executionStageIds"] = json!(vec!["body"; 129]);
    assert!(execution_order(&graph).is_err());

    let stages: Vec<_> = (0..128)
        .map(|id| json!({"id": format!("stage{id}")}))
        .collect();
    let mut graph = json!({"stages": stages});
    assert_eq!(
        execution_order(&graph).unwrap(),
        (0..128).collect::<Vec<_>>()
    );
    graph["stages"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id": "overbound"}));
    assert!(execution_order(&graph).is_err());
}
