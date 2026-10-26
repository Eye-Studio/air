use crate::physics::jolt::rocket_pad::{source_contact_cloud, RocketPadContacts};
use crate::scene::rocket_authoring::RocketAuthoring;
#[test]
fn rocket_pad_corrects_shared_flight_and_bypasses_orbit_exactly() {
    let authored = RocketAuthoring::shared();
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap();
    let packet: serde_json::Value =
        serde_json::from_slice(&std::fs::read(root.join(&authored.render.mesh)).unwrap()).unwrap();
    let positions: Vec<f64> =
        serde_json::from_value(packet["meshes"][0]["positions"].clone()).unwrap();
    let cloud = source_contact_cloud(&positions, authored.contact.pivot).unwrap();
    assert_eq!(cloud.len(), 5382);
    let mut pad = RocketPadContacts::new(
        &[cloud],
        authored.contact.mass_kg,
        authored.contact.half_size,
        authored.contact.origin,
        authored.right,
        authored.forward,
    )
    .unwrap();
    let columns = [authored.right, authored.forward, authored.up.map(|v| -v)];
    let mut flight = authored.flight().unwrap();
    for _ in 0..600 {
        let before = flight.snapshot().unwrap();
        flight.advance(authored.step).unwrap();
        let predicted = flight.snapshot().unwrap();
        if let Some(correction) = pad
            .resolve("vehicle", authored.step, &before, &predicted, columns)
            .unwrap()
        {
            flight
                .apply_contact_correction(&correction.displacement, &correction.delta_velocity)
                .unwrap();
        }
    }
    let resting = flight.snapshot().unwrap();
    // Source pivot is 22.5m above source bottom, not the 25m authored initial clearance.
    let pad_altitude = authored
        .contact
        .origin
        .iter()
        .map(|v| v * v)
        .sum::<f64>()
        .sqrt()
        - authored.body[0];
    assert!(
        (resting[15] - pad_altitude - 22.5).abs() < 0.01,
        "{}",
        resting[15]
    );
    flight.set_throttle(1.).unwrap();
    for _ in 0..120 {
        let before = flight.snapshot().unwrap();
        flight.advance(authored.step).unwrap();
        let predicted = flight.snapshot().unwrap();
        if let Some(correction) = pad
            .resolve("vehicle", authored.step, &before, &predicted, columns)
            .unwrap()
        {
            flight
                .apply_contact_correction(&correction.displacement, &correction.delta_velocity)
                .unwrap();
        }
    }
    assert!(flight.snapshot().unwrap()[15] > resting[15] + 5.);
    let mut far = flight.snapshot().unwrap();
    for i in 0..3 {
        far[1 + i] += authored.forward[i] * 200000.;
    }
    let before = far.clone();
    assert!(pad
        .resolve("vehicle", authored.step, &far, &far, columns)
        .unwrap()
        .is_none());
    assert_eq!(far, before); // No float contact roundtrip in orbit.
    assert!(pad
        .resolve("detached", authored.step, &far, &far, columns)
        .is_err());
}
