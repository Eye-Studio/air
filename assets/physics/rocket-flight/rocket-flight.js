/**
 * WASM binding wrapper: stores a built [`Mesh`] and clones buffers for JS.
 */
export class OrbitalShellMesh {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        OrbitalShellMeshFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_orbitalshellmesh_free(ptr, 0);
    }
    /**
     * @returns {Uint32Array}
     */
    indices() {
        const ret = wasm.orbitalshellmesh_indices(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @param {number} major
     * @param {number} tube
     * @param {number} offset_x
     * @param {number} offset_y
     * @param {number} offset_z
     * @param {number} i0
     * @param {number} i1
     */
    constructor(major, tube, offset_x, offset_y, offset_z, i0, i1) {
        const ret = wasm.orbitalshellmesh_new(major, tube, offset_x, offset_y, offset_z, i0, i1);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0];
        OrbitalShellMeshFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @returns {Float64Array}
     */
    positions() {
        const ret = wasm.orbitalshellmesh_positions(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
}
if (Symbol.dispose) OrbitalShellMesh.prototype[Symbol.dispose] = OrbitalShellMesh.prototype.free;

export class RocketFlight {
    static __wrap(ptr) {
        const obj = Object.create(RocketFlight.prototype);
        obj.__wbg_ptr = ptr;
        RocketFlightFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        RocketFlightFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_rocketflight_free(ptr, 0);
    }
    /**
     * @param {number} seconds
     */
    advance(seconds) {
        const ret = wasm.rocketflight_advance(this.__wbg_ptr, seconds);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Apply only the contact solver's displacement and impulse after propagation.
     * Gravity, thrust, fuel and the final kick remain owned by the shared kernel.
     * @param {Float64Array} displacement
     * @param {Float64Array} delta_velocity
     */
    apply_contact_correction(displacement, delta_velocity) {
        const ptr0 = passArrayF64ToWasm0(displacement, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArrayF64ToWasm0(delta_velocity, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.rocketflight_apply_contact_correction(this.__wbg_ptr, ptr0, len0, ptr1, len1);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @returns {Float64Array}
     */
    components() {
        const ret = wasm.rocketflight_components(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Body: radius, mu, density0, scaleHeight, atmosphereHeight.
     * State: position3, velocity3, direction3, payloadKg, throttle.
     * Components: repeated id,dryKg,fuelKg,thrustN,IspSeconds,ignited.
     * @param {Float64Array} body
     * @param {Float64Array} state
     * @param {Float64Array} components
     * @param {Float64Array} aerodynamic
     */
    constructor(body, state, components, aerodynamic) {
        const ptr0 = passArrayF64ToWasm0(body, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArrayF64ToWasm0(state, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ptr2 = passArrayF64ToWasm0(components, wasm.__wbindgen_malloc);
        const len2 = WASM_VECTOR_LEN;
        const ptr3 = passArrayF64ToWasm0(aerodynamic, wasm.__wbindgen_malloc);
        const len3 = WASM_VECTOR_LEN;
        const ret = wasm.rocketflight_new(ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0];
        RocketFlightFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * Debug-only mass addition; does not advance, reset or snap the flight state.
     */
    refill_propellant() {
        const ret = wasm.rocketflight_refill_propellant(this.__wbg_ptr);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Returns an independently owned coasting body, not a second alias to parent.
     * The caller authors aerodynamics for each post-separation body separately.
     * @param {number} id
     * @param {Float64Array} velocity
     * @param {Float64Array} aerodynamic
     * @returns {RocketFlight}
     */
    separate(id, velocity, aerodynamic) {
        const ptr0 = passArrayF64ToWasm0(velocity, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArrayF64ToWasm0(aerodynamic, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.rocketflight_separate(this.__wbg_ptr, id, ptr0, len0, ptr1, len1);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return RocketFlight.__wrap(ret[0]);
    }
    /**
     * @param {Float64Array} values
     */
    set_aerodynamics(values) {
        const ptr0 = passArrayF64ToWasm0(values, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.rocketflight_set_aerodynamics(this.__wbg_ptr, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @param {number} x
     * @param {number} y
     * @param {number} z
     */
    set_direction(x, y, z) {
        const ret = wasm.rocketflight_set_direction(this.__wbg_ptr, x, y, z);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @param {number} id
     * @param {number} ignited
     */
    set_ignited(id, ignited) {
        const ret = wasm.rocketflight_set_ignited(this.__wbg_ptr, id, ignited);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @param {number} throttle
     */
    set_throttle(throttle) {
        const ret = wasm.rocketflight_set_throttle(this.__wbg_ptr, throttle);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Owned copy, ABI1: version,pos3,vel3,dir3,mass,thrust,flow,flame,smokeDensity,
     * altitude,periapsisRadius,apoapsisRadius,bound,safeOrbit (20 f64 values).
     * Infinite apoapsis is intentional for unbound trajectories, never a NaN.
     * @returns {Float64Array}
     */
    snapshot() {
        const ret = wasm.rocketflight_snapshot(this.__wbg_ptr);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
}
if (Symbol.dispose) RocketFlight.prototype[Symbol.dispose] = RocketFlight.prototype.free;

export class RocketPlumeState {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        RocketPlumeStateFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_rocketplumestate_free(ptr, 0);
    }
    /**
     * @param {number} dt
     * @param {Float64Array} snapshot
     * @param {Float64Array} basis
     * @param {Float64Array} wind
     * @param {number} ground_radius
     */
    advance(dt, snapshot, basis, wind, ground_radius) {
        const ptr0 = passArrayF64ToWasm0(snapshot, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArrayF64ToWasm0(basis, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ptr2 = passArrayF64ToWasm0(wind, wasm.__wbindgen_malloc);
        const len2 = WASM_VECTOR_LEN;
        const ret = wasm.rocketplumestate_advance(this.__wbg_ptr, dt, ptr0, len0, ptr1, len1, ptr2, len2, ground_radius);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    clear() {
        wasm.rocketplumestate_clear(this.__wbg_ptr);
    }
    /**
     * @returns {Uint32Array}
     */
    counts() {
        const ret = wasm.rocketplumestate_counts(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    enable_persistent_smoke() {
        const ret = wasm.rocketplumestate_enable_persistent_smoke(this.__wbg_ptr);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Packed p0/radius/p1/emission/color/pad, matching finite lamp storage.
     * @param {Float64Array} origin
     * @param {number} body_radius
     * @returns {Float64Array}
     */
    lights(origin, body_radius) {
        const ptr0 = passArrayF64ToWasm0(origin, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.rocketplumestate_lights(this.__wbg_ptr, ptr0, len0, body_radius);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v2;
    }
    /**
     * @param {Float64Array} nozzles
     * @param {number} nominal_thrust
     */
    constructor(nozzles, nominal_thrust) {
        const ptr0 = passArrayF64ToWasm0(nozzles, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.rocketplumestate_new(ptr0, len0, nominal_thrust);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0];
        RocketPlumeStateFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * Packed position3/radius/color3/opacity/kind rows. kind: flame0, smoke1.
     * @param {Float64Array} origin
     * @returns {Float64Array}
     */
    particles(origin) {
        const ptr0 = passArrayF64ToWasm0(origin, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.rocketplumestate_particles(this.__wbg_ptr, ptr0, len0);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v2;
    }
    /**
     * @param {Float64Array} particles
     * @param {Float64Array} lights
     * @param {Float64Array} origin
     * @param {number} body_radius
     * @param {Float64Array} sun
     * @param {number} sun_intensity
     * @returns {Float64Array}
     */
    shade_particles(particles, lights, origin, body_radius, sun, sun_intensity) {
        const ptr0 = passArrayF64ToWasm0(particles, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArrayF64ToWasm0(lights, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ptr2 = passArrayF64ToWasm0(origin, wasm.__wbindgen_malloc);
        const len2 = WASM_VECTOR_LEN;
        const ptr3 = passArrayF64ToWasm0(sun, wasm.__wbindgen_malloc);
        const len3 = WASM_VECTOR_LEN;
        const ret = wasm.rocketplumestate_shade_particles(this.__wbg_ptr, ptr0, len0, ptr1, len1, ptr2, len2, body_radius, ptr3, len3, sun_intensity);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v5 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v5;
    }
    /**
     * @param {Float64Array} particles
     * @param {Float64Array} lights
     * @param {Float64Array} origin
     * @param {number} body_radius
     * @param {Float64Array} sun
     * @param {number} sun_intensity
     * @param {Float64Array} air
     * @returns {Float64Array}
     */
    shade_particles_in_air(particles, lights, origin, body_radius, sun, sun_intensity, air) {
        const ptr0 = passArrayF64ToWasm0(particles, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArrayF64ToWasm0(lights, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ptr2 = passArrayF64ToWasm0(origin, wasm.__wbindgen_malloc);
        const len2 = WASM_VECTOR_LEN;
        const ptr3 = passArrayF64ToWasm0(sun, wasm.__wbindgen_malloc);
        const len3 = WASM_VECTOR_LEN;
        const ptr4 = passArrayF64ToWasm0(air, wasm.__wbindgen_malloc);
        const len4 = WASM_VECTOR_LEN;
        const ret = wasm.rocketplumestate_shade_particles_in_air(this.__wbg_ptr, ptr0, len0, ptr1, len1, ptr2, len2, body_radius, ptr3, len3, sun_intensity, ptr4, len4);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v6 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v6;
    }
}
if (Symbol.dispose) RocketPlumeState.prototype[Symbol.dispose] = RocketPlumeState.prototype.free;

/**
 * @returns {number}
 */
export function get_physics_buffer_ptr() {
    const ret = wasm.get_physics_buffer_ptr();
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return ret[0] >>> 0;
}

/**
 * Returns the Wasm instance's WebAssembly.Memory so JS can create a view at get_physics_buffer_ptr().
 * @returns {any}
 */
export function get_physics_memory() {
    const ret = wasm.get_physics_memory();
    return ret;
}

/**
 * @returns {number}
 */
export function physics_buffer_len() {
    const ret = wasm.physics_buffer_len();
    return ret >>> 0;
}

/**
 * @param {number} dt
 * @param {number} g
 * @param {number} ground_y
 * @param {number} floor_bounce
 * @param {number} obj_bounce
 * @param {number} player_delta_vx
 * @param {number} player_delta_vz
 * @param {boolean} can_accel
 * @param {number} _max_speed
 * @param {number} damping
 * @param {number} player_index
 */
export function physics_step(dt, g, ground_y, floor_bounce, obj_bounce, player_delta_vx, player_delta_vz, can_accel, _max_speed, damping, player_index) {
    const ret = wasm.physics_step(dt, g, ground_y, floor_bounce, obj_bounce, player_delta_vx, player_delta_vz, can_accel, _max_speed, damping, player_index);
    if (ret[1]) {
        throw takeFromExternrefTable0(ret[0]);
    }
}

/**
 * @param {number} dt
 * @param {number} g
 * @param {number} earth_radius
 * @param {number} up_x
 * @param {number} up_y
 * @param {number} up_z
 * @param {number} _floor_bounce
 * @param {number} obj_bounce
 * @param {number} player_delta_vx
 * @param {number} player_delta_vy
 * @param {number} player_delta_vz
 * @param {boolean} can_accel
 * @param {number} _max_speed
 * @param {number} damping
 * @param {number} player_index
 */
export function physics_step_planet_local(dt, g, earth_radius, up_x, up_y, up_z, _floor_bounce, obj_bounce, player_delta_vx, player_delta_vy, player_delta_vz, can_accel, _max_speed, damping, player_index) {
    const ret = wasm.physics_step_planet_local(dt, g, earth_radius, up_x, up_y, up_z, _floor_bounce, obj_bounce, player_delta_vx, player_delta_vy, player_delta_vz, can_accel, _max_speed, damping, player_index);
    if (ret[1]) {
        throw takeFromExternrefTable0(ret[0]);
    }
}

/**
 * A motor idles at 5%; below that threshold S cuts it off instead of stalling.
 * @returns {number}
 */
export function rocket_min_throttle() {
    const ret = wasm.rocket_min_throttle();
    return ret;
}

/**
 * Basis: exactly forward3, right3, up3. Controls: exactly pitch, yaw, throttle.
 * Returns owned forward3, right3, up3, throttle, angular_speed (radians/s).
 * All inputs must be finite; ranges and basis admission follow the shared kernel.
 * @param {Float64Array} basis
 * @param {Float64Array} controls
 * @param {number} dt
 * @param {number} max_angular_speed
 * @returns {Float64Array}
 */
export function step_rocket_attitude(basis, controls, dt, max_angular_speed) {
    const ptr0 = passArrayF64ToWasm0(basis, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ptr1 = passArrayF64ToWasm0(controls, wasm.__wbindgen_malloc);
    const len1 = WASM_VECTOR_LEN;
    const ret = wasm.step_rocket_attitude(ptr0, len0, ptr1, len1, dt, max_angular_speed);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v3 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v3;
}

/**
 * Keyboard lever: 40 percentage points per second, independent of frame rate.
 * @param {number} current
 * @param {number} axis
 * @param {number} dt
 * @returns {number}
 */
export function step_rocket_throttle(current, axis, dt) {
    const ret = wasm.step_rocket_throttle(current, axis, dt);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return ret[0];
}

/**
 * @param {number} current
 * @param {number} remembered
 * @returns {number}
 */
export function toggle_rocket_throttle(current, remembered) {
    const ret = wasm.toggle_rocket_throttle(current, remembered);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return ret[0];
}
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg___wbindgen_memory_9751d9a3017e7c25: function() {
            const ret = wasm.memory;
            return ret;
        },
        __wbg___wbindgen_throw_ea4887a5f8f9a9db: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbindgen_cast_0000000000000001: function(arg0, arg1) {
            // Cast intrinsic for `Ref(String) -> Externref`.
            const ret = getStringFromWasm0(arg0, arg1);
            return ret;
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            const offset = table.grow(4);
            table.set(0, undefined);
            table.set(offset + 0, undefined);
            table.set(offset + 1, null);
            table.set(offset + 2, true);
            table.set(offset + 3, false);
        },
    };
    return {
        __proto__: null,
        "./rocket-flight_bg.js": import0,
    };
}

const OrbitalShellMeshFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_orbitalshellmesh_free(ptr, 1));
const RocketFlightFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_rocketflight_free(ptr, 1));
const RocketPlumeStateFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_rocketplumestate_free(ptr, 1));

function getArrayF64FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
}

function getArrayU32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

let cachedFloat64ArrayMemory0 = null;
function getFloat64ArrayMemory0() {
    if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) {
        cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
    }
    return cachedFloat64ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    return decodeText(ptr >>> 0, len);
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function passArrayF64ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 8, 8) >>> 0;
    getFloat64ArrayMemory0().set(arg, ptr / 8);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(ptr, len) {
    numBytesDecoded += len;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
        cachedTextDecoder.decode();
        numBytesDecoded = len;
    }
    return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedFloat64ArrayMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = module.ok && expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;


    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('rocket-flight_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
