//! Thin adapter for the shared physics/effects emitter packet and existing lamp ABI.
use crate::{constants::{scene_abi::line_light_prim as abi, MAX_LINE_LIGHTS}, math::Vec3, scene::SceneGpuData};
use air_physics::rocket_plume::PlumeLight;

pub(super) fn append(scene: &mut SceneGpuData, lights: &[PlumeLight], eye: Vec3) -> Result<(), String> {
    let count = scene.line_light_count as usize;
    if count.checked_add(lights.len()).is_none_or(|n| n > MAX_LINE_LIGHTS)
        || scene.line_light_data.len() != MAX_LINE_LIGHTS * abi::FLOATS || !eye.x.is_finite()
        || !eye.y.is_finite() || !eye.z.is_finite() {
        return Err("Rocket emitter capacity or origin".into());
    }
    let origin = [eye.x, eye.y, eye.z];
    let mut rows = Vec::with_capacity(lights.len());
    for light in lights {
        if !light.radius.is_finite() || light.radius <= 0. || !light.emission.is_finite()
            || light.emission < 0. || light.color.iter().any(|v| !v.is_finite() || *v < 0.) {
            return Err("Invalid rocket emitter".into());
        }
        let mut row = [0f32; abi::FLOATS];
        for i in 0..3 {
            row[abi::P0_RADIUS+i] = (light.p0[i]-origin[i]) as f32;
            row[abi::P1_EMISSION+i] = (light.p1[i]-origin[i]) as f32;
            row[abi::COLOR_PAD+i] = light.color[i] as f32;
        }
        row[abi::P0_RADIUS+3] = light.radius as f32;
        row[abi::P1_EMISSION+3] = light.emission as f32;
        if row.iter().any(|v| !v.is_finite()) { return Err("Rocket emitter exceeds local GPU range".into()); }
        rows.push(row);
    }
    for (index,row) in rows.iter().enumerate() {
        let start = (count+index)*abi::FLOATS;
        scene.line_light_data[start..start+abi::FLOATS].copy_from_slice(row);
    }
    scene.line_light_count = (count+rows.len()) as u32;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn scene() -> SceneGpuData { SceneGpuData {
        sphere_count:0,box_count:0,line_light_count:0,sphere_data:vec![],box_data:vec![],
        line_light_data:vec![0.;MAX_LINE_LIGHTS*abi::FLOATS],character_data:vec![],
    } }
    fn light() -> PlumeLight { PlumeLight {p0:[1e12+0.25,2.5,-1e12],p1:[1e12+0.25,0.05,-1e12],
        radius:0.85,emission:3.5,color:[1.,0.32,0.03]} }
    #[test]
    fn append_rebases_before_f32_and_preserves_authored_lamps() {
        let mut scene=scene();scene.line_light_count=1;scene.line_light_data[..abi::FLOATS].fill(17.);
        append(&mut scene,&[light()],Vec3::new(1e12,0.,-1e12)).unwrap();
        assert_eq!(scene.line_light_count,2);assert!(scene.line_light_data[..abi::FLOATS].iter().all(|v|*v==17.));
        assert_eq!(scene.line_light_data[abi::FLOATS+abi::P0_RADIUS],0.25);
        assert_eq!(scene.line_light_data[abi::FLOATS+abi::P1_EMISSION+1],0.05f32);
        assert_eq!(scene.line_light_data[abi::FLOATS+abi::COLOR_PAD+3],0.);
    }
    #[test]
    fn append_is_transactional_on_overflow_poison_and_invalid_origin() {
        let mut scene=scene();let original=scene.line_light_data.clone();let mut bad=light();bad.p1[2]=f64::NAN;
        assert!(append(&mut scene,&[light(),bad],Vec3::new(0.,0.,0.)).is_err());
        assert_eq!(scene.line_light_count,0);assert_eq!(scene.line_light_data,original);
        assert!(append(&mut scene,&vec![light();MAX_LINE_LIGHTS+1],Vec3::new(0.,0.,0.)).is_err());
        assert!(append(&mut scene,&[],Vec3::new(f64::NAN,0.,0.)).is_err());
        append(&mut scene,&[],Vec3::new(0.,0.,0.)).unwrap();assert_eq!(scene.line_light_count,0);
    }
}
