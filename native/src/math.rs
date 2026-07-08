#[derive(Clone, Copy, Debug)]
pub struct Vec3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

impl Vec3 {
    pub const ZERO: Self = Self { x: 0.0, y: 0.0, z: 0.0 };

    pub fn new(x: f64, y: f64, z: f64) -> Self {
        Self { x, y, z }
    }

    pub fn normalize(self) -> Self {
        let len = (self.x * self.x + self.y * self.y + self.z * self.z).sqrt().max(1e-12);
        Self {
            x: self.x / len,
            y: self.y / len,
            z: self.z / len,
        }
    }

    pub fn cross(self, b: Self) -> Self {
        Self {
            x: self.y * b.z - self.z * b.y,
            y: self.z * b.x - self.x * b.z,
            z: self.x * b.y - self.y * b.x,
        }
    }

    pub fn dot(self, b: Self) -> f64 {
        self.x * b.x + self.y * b.y + self.z * b.z
    }

    pub fn add(self, b: Self) -> Self {
        Self {
            x: self.x + b.x,
            y: self.y + b.y,
            z: self.z + b.z,
        }
    }

    pub fn sub(self, b: Self) -> Self {
        Self {
            x: self.x - b.x,
            y: self.y - b.y,
            z: self.z - b.z,
        }
    }

    pub fn scale(self, s: f64) -> Self {
        Self {
            x: self.x * s,
            y: self.y * s,
            z: self.z * s,
        }
    }

    pub fn length(self) -> f64 {
        (self.x * self.x + self.y * self.y + self.z * self.z).sqrt()
    }

    pub fn as_f32(self) -> [f32; 3] {
        [self.x as f32, self.y as f32, self.z as f32]
    }

    pub fn rotate_around_axis(v: Vec3, axis: Vec3, angle_rad: f64) -> Vec3 {
        let a = axis.normalize();
        let c = angle_rad.cos();
        let s = angle_rad.sin();
        let k = v.dot(a) * (1.0 - c);
        Vec3::new(
            v.x * c + (a.y * v.z - a.z * v.y) * s + a.x * k,
            v.y * c + (a.z * v.x - a.x * v.z) * s + a.y * k,
            v.z * c + (a.x * v.y - a.y * v.x) * s + a.z * k,
        )
    }

    pub fn body_up(pos: Vec3, body_center: Vec3) -> Vec3 {
        pos.sub(body_center).normalize()
    }

    pub fn tangent_basis(up: Vec3) -> (Vec3, Vec3) {
        let mut east = Vec3::new(0.0, 1.0, 0.0).cross(up);
        if east.x.abs() + east.y.abs() + east.z.abs() < 1e-5 {
            east = Vec3::new(0.0, 0.0, 1.0).cross(up);
        }
        east = east.normalize();
        let north = up.cross(east).normalize();
        (east, north)
    }
}

pub struct CameraBasis {
    pub forward: Vec3,
    pub right: Vec3,
    pub up: Vec3,
}

pub fn ball_camera_basis(
    pos: Vec3,
    body_center: Vec3,
    yaw_deg: f64,
    pitch_deg: f64,
    roll_deg: f64,
) -> CameraBasis {
    let body_up = Vec3::body_up(pos, body_center);
    let (east, north) = Vec3::tangent_basis(body_up);
    let yaw = yaw_deg.to_radians();
    let pitch = pitch_deg.to_radians();
    let roll = roll_deg.to_radians();

    let flat_forward = east
        .scale(yaw.sin())
        .add(north.scale(yaw.cos()))
        .normalize();
    let mut right = body_up.cross(flat_forward).normalize();
    let forward = Vec3::rotate_around_axis(flat_forward, right, -pitch).normalize();
    let mut up = forward.cross(right).normalize();

    if roll.abs() > 1e-8 {
        right = Vec3::rotate_around_axis(right, forward, roll).normalize();
        up = forward.cross(right).normalize();
    }

    CameraBasis {
        forward,
        right,
        up,
    }
}

pub fn camera_basis(yaw_deg: f64, pitch_deg: f64, roll_deg: f64) -> CameraBasis {
    let yaw = yaw_deg.to_radians();
    let pitch = pitch_deg.to_radians();
    let roll = roll_deg.to_radians();

    let forward = Vec3::new(
        pitch.cos() * yaw.sin(),
        pitch.sin(),
        pitch.cos() * yaw.cos(),
    )
    .normalize();

    let mut right = Vec3::new(forward.z, 0.0, -forward.x).normalize();
    let mut up = right.cross(forward).normalize();

    let cr = roll.cos();
    let sr = roll.sin();
    right = Vec3::new(
        right.x * cr + up.x * sr,
        right.y * cr + up.y * sr,
        right.z * cr + up.z * sr,
    )
    .normalize();
    up = right.cross(forward).normalize();

    CameraBasis {
        forward,
        right,
        up,
    }
}

pub fn surface_frame(
    body_center: Vec3,
    body_radius: f64,
    lat_deg: f64,
    lon_deg: f64,
) -> (Vec3, Vec3, Vec3, Vec3) {
    let lat = lat_deg.to_radians();
    let lon = lon_deg.to_radians();
    let cos_lat = lat.cos();
    let sin_lat = lat.sin();
    let cos_lon = lon.cos();
    let sin_lon = lon.sin();

    let up = Vec3::new(cos_lat * sin_lon, sin_lat, cos_lat * cos_lon).normalize();
    let east = Vec3::new(cos_lon, 0.0, -sin_lon).normalize();
    let north = Vec3::new(-sin_lat * sin_lon, cos_lat, -sin_lat * cos_lon).normalize();
    let origin = body_center.add(up.scale(body_radius));
    (origin, up, east, north)
}

pub fn local_surface_point(
    origin: Vec3,
    east: Vec3,
    north: Vec3,
    up: Vec3,
    east_m: f64,
    height_m: f64,
    north_m: f64,
) -> Vec3 {
    let tangent = origin
        .add(east.scale(east_m))
        .add(north.scale(north_m));
    tangent.add(up.scale(height_m))
}
