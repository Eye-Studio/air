/** Reuse an owned, read-only BVH packet only for bit-identical source inputs. */
export function createCharacterShadowRefitCache(packet) {
  let last = null;

  const words = value => new Uint32Array(value.buffer, value.byteOffset, value.length);
  const equal = (a, b) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  };

  return function refit(positions, uvs, model) {
    const inputs = [model, positions, uvs];
    // Aliasing the output makes refit itself mutate inputs. Preserve the original
    // refit's validation/read-write behavior for that case and generic matrices.
    const cacheable = inputs.every(value => value instanceof Float32Array
      && value.buffer instanceof ArrayBuffer && value.buffer !== packet.data.buffer);
    const bits = cacheable ? inputs.map(words) : null;
    if (last && bits && bits.every((value, index) => equal(value, last[index]))) return packet;

    const previous = last;
    last = null; // A failed refit cannot leave a trusted cached packet behind.
    const result = packet.refit(positions, uvs, model);
    if (bits) {
      last = bits.map((value, index) => {
        const snapshot = previous?.[index]?.length === value.length
          ? previous[index] : new Uint32Array(value.length);
        snapshot.set(value);
        return snapshot;
      });
    }
    return result;
  };
}
