//! Admission of shared overview packets, not a native height-field implementation.
use std::sync::OnceLock;

pub const HEADER_FLOATS: usize = 16;
pub const HEADER_BYTES: u64 = HEADER_FLOATS as u64 * 4;
const WIDTH: usize = 2160;
const HEIGHT: usize = 1080;
const PACKET_FLOATS: usize = HEADER_FLOATS + WIDTH * HEIGHT;

pub fn validate(data: &[f32]) -> Result<bool, String> {
    if data.len() == HEADER_FLOATS && data.iter().all(|v| *v == 0.) {
        return Ok(false);
    }
    if data.len() != PACKET_FLOATS
        || data.iter().any(|v| !v.is_finite())
        || data[0] != 1.
        || data[1] != 1.
        || data[2] != WIDTH as f32
        || data[3] != HEIGHT as f32
        || data[4] < -12000.
        || data[5] > 10000.
        || data[4] > data[5]
        || !(1. ..=10000.).contains(&data[6])
        || data[7..9].iter().any(|v| *v < data[4] || *v > data[5])
        || data[9..HEADER_FLOATS].iter().any(|v| *v != 0.)
    {
        return Err("Native global relief requires a valid shared v1 overview packet".into());
    }
    let mut minimum = f32::INFINITY;
    let mut maximum = f32::NEG_INFINITY;
    for value in &data[HEADER_FLOATS..] {
        minimum = minimum.min(*value);
        maximum = maximum.max(*value);
    }
    if minimum != data[4] || maximum != data[5] {
        return Err("Global relief payload differs from published bounds".into());
    }
    Ok(true)
}

fn decode(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.len() != PACKET_FLOATS * 4 {
        return Err("Global relief binary length".into());
    }
    let packet: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|word| f32::from_le_bytes(word.try_into().unwrap()))
        .collect();
    validate(&packet)?;
    Ok(packet)
}

pub fn overview() -> &'static [f32] {
    static PACKET: OnceLock<Vec<f32>> = OnceLock::new();
    PACKET.get_or_init(|| {
        decode(include_bytes!(concat!(
            env!("OUT_DIR"),
            "/planet-overview.bin"
        )))
        .expect("Build-exported SHA-verified planetary overview")
    })
}

pub struct GlobalReliefBuffer {
    buffer: wgpu::Buffer,
    enabled: bool,
}

impl GlobalReliefBuffer {
    pub fn new(device: &wgpu::Device) -> Self {
        Self::prepare(device, &[0.; HEADER_FLOATS]).expect("Disabled global relief header")
    }
    fn prepare(device: &wgpu::Device, data: &[f32]) -> Result<Self, String> {
        let enabled = validate(data)?;
        let bytes = std::mem::size_of_val(data) as u64;
        if bytes > u64::from(device.limits().max_storage_buffer_binding_size)
            || bytes > device.limits().max_buffer_size
        {
            return Err("Global relief packet exceeds device storage limits".into());
        }
        use wgpu::util::DeviceExt;
        let buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("shared-global-relief"),
            contents: bytemuck::cast_slice(data),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
        });
        Ok(Self { buffer, enabled })
    }
    pub fn buffer(&self) -> &wgpu::Buffer {
        &self.buffer
    }
    pub fn enabled(&self) -> bool {
        self.enabled
    }
    pub fn replace(&mut self, device: &wgpu::Device, data: &[f32]) -> Result<(), String> {
        // Validate and initialize the replacement before changing the live handle.
        let candidate = Self::prepare(device, data)?;
        *self = candidate;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actual_shared_overview_is_finite_and_admitted() {
        let packet = overview();
        assert!(validate(packet).unwrap());
        assert_eq!(packet.len(), PACKET_FLOATS);
        assert!(packet[4] < -10000. && packet[5] > 6000.);
    }
    #[test]
    fn malformed_or_future_packets_fail_closed() {
        assert!(!validate(&[0.; HEADER_FLOATS]).unwrap());
        assert!(validate(&[]).is_err());
        for (index, value) in [
            (0, 2.),
            (1, 0.),
            (2, 100.),
            (3, 1.),
            (4, -12001.),
            (5, 10001.),
            (6, 0.5),
            (7, 12001.),
            (9, 1.),
            (HEADER_FLOATS + 10, f32::NAN),
            (HEADER_FLOATS + 10, 20000.),
        ] {
            let mut packet = overview().to_vec();
            packet[index] = value;
            assert!(validate(&packet).is_err(), "index {index}");
        }
        assert!(decode(&[0; 64]).is_err());
    }
}
